package com.demo.model;

import com.fasterxml.jackson.annotation.JsonProperty;
import javax.validation.constraints.*;

public class CreateUserRequest {
    /** 用户名 */
    @NotBlank
    @JsonProperty("userName")
    private String name;
    /** 年龄 */
    @Min(0) @Max(150)
    private Integer age;
    /** 邮箱 */
    @Email
    private String email;
    /** 地址 */
    private Address address;
}
