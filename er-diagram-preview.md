```mermaid
erDiagram
  CUSTOMER ||--o{ CONVERSATION : has
  EMPLOYEE ||--o{ CONVERSATION : handles
  CUSTOMER ||--o{ ORDERS : places
  PRODUCT ||--o{ ORDERS : "ordered in"
  CUSTOMER ||--o{ FOLLOW_UP : has
  EMPLOYEE ||--o{ FOLLOW_UP : handles

  CUSTOMER {
    int Customer_ID PK
    string Customer_Name
    string Phone
    string Email
    string Address
    string City
    string Customer_Type
  }
  EMPLOYEE {
    int Employee_ID PK
    string Employee_Name
    string Phone
    string Email
    string Role
    date Joining_Date
  }
  CONVERSATION {
    int Conversation_ID PK
    int Customer_ID FK
    int Employee_ID FK
    date Conversation_Date
    string Status
    string Last_Message
  }
  PRODUCT {
    int Product_ID PK
    string Product_Name
    string Category
    decimal Price
    int Stock
  }
  ORDERS {
    int Order_ID PK
    int Customer_ID FK
    int Product_ID FK
    int Quantity
    decimal Total_Amount
    date Order_Date
    string Order_Status
  }
  FOLLOW_UP {
    int FollowUp_ID PK
    int Customer_ID FK
    int Employee_ID FK
    date FollowUp_Date
    string Status
  }
```
